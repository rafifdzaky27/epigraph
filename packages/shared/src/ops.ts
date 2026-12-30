import { z } from 'zod';
import { PictureComplaint, PictureTarget, Settings } from './entities';
import { MysteryStatus, NoteTarget } from './enums';
import { ErrorCode } from './errors';
import { Id, Timestamp } from './ids';
import { Bookmark, ReadingPlace } from './reader';
import { Rev } from './sync';

/**
 * Everything the reader changes. The device applies an operation to its own data first and then sends
 * it from the outbox. The server applies each `opId` once, so sending twice is safe.
 */
export const OP_SCHEMAS = {
  /** Ticks chapters. Queues a recap for each one that has none. */
  'read.tick': z.object({ bookId: Id, chapterIds: z.array(Id).min(1) }),
  'read.untick': z.object({ bookId: Id, chapterIds: z.array(Id).min(1) }),
  /** Ticks this chapter and every chapter before it. */
  'read.tick_up_to': z.object({ bookId: Id, chapterId: Id }),

  /** Null goes back to the text from the book. The same holds for the name and the aliases. */
  'card.edit_summary': z.object({
    cardId: Id,
    summary: z.string().trim().min(1).max(4000).nullable(),
    /** `textDeps.summary` of the card when the reader began to edit. The new text is hidden with them. */
    chapterIds: z.array(Id).optional(),
  }),
  'card.edit_name': z.object({ cardId: Id, name: z.string().trim().min(1).max(200).nullable() }),
  'card.edit_aliases': z.object({
    cardId: Id,
    aliases: z.array(z.string().trim().min(1).max(200)).max(30).nullable(),
  }),
  /** Uses a picture that is already stored. Null removes the hero picture. */
  'card.set_hero': z.object({ cardId: Id, imageId: Id.nullable() }),
  /** Null goes back to the cover. */
  'book.set_hero': z.object({ bookId: Id, imageId: Id.nullable() }),

  'note.add': z.object({
    noteId: Id,
    bookId: Id,
    targetType: NoteTarget,
    targetId: Id,
    text: z.string().trim().min(1).max(20_000),
  }),
  /**
   * `was` is the text that the editor started from. When another device has stored a different one meanwhile,
   * the newer of the two stays and the other becomes a note of its own. The same holds for a theory, whose
   * other text becomes a note on the mystery.
   */
  'note.edit': z.object({
    noteId: Id,
    text: z.string().trim().min(1).max(20_000),
    was: z.string().max(20_000).optional(),
  }),
  'note.delete': z.object({ noteId: Id }),

  'mystery.add': z.object({
    mysteryId: Id,
    bookId: Id,
    question: z.string().trim().min(1).max(1000),
    cardIds: z.array(Id).max(20),
  }),
  /** Only for mysteries written by the reader. */
  'mystery.edit_question': z.object({ mysteryId: Id, question: z.string().trim().min(1).max(1000) }),
  /** Hides the mystery for good, together with its clues. */
  'mystery.delete': z.object({ mysteryId: Id }),
  'mystery.write_theory': z.object({
    mysteryId: Id,
    theory: z.string().trim().min(1).max(20_000).nullable(),
    was: z.string().max(20_000).nullable().optional(),
  }),
  /** `answer` is the reader's own text and is kept only for `solved`. */
  'mystery.set_status': z.object({
    mysteryId: Id,
    status: MysteryStatus,
    answer: z.string().trim().min(1).max(4000).nullable(),
  }),
  'mystery.accept_answer': z.object({ mysteryId: Id, answerId: Id }),
  'mystery.reject_answer': z.object({ mysteryId: Id, answerId: Id }),
  'clue.add': z.object({
    clueId: Id,
    mysteryId: Id,
    chapterId: Id,
    text: z.string().trim().min(1).max(2000),
    quote: z.string().trim().min(1).max(400).nullable(),
  }),
  /** Only for clues written by the reader. */
  'clue.delete': z.object({ mysteryId: Id, clueId: Id }),

  /**
   * Turns a "not revealed" answer into a mystery. `clueIds` has one new id for each clue of the
   * answer, in the same order.
   */
  'question.save_as_mystery': z.object({ questionId: Id, mysteryId: Id, clueIds: z.array(Id) }),

  'recap.remove_picture': z.object({ recapId: Id, blockId: Id }),
  /** Undoes `recap.remove_picture`. */
  'recap.restore_picture': z.object({ recapId: Id, blockId: Id }),
  'recap.set_picture': z.object({ recapId: Id, blockId: Id, imageId: Id }),

  /** Null takes the rating back. The target is the place where the reader looked at the picture. */
  'picture.rate': PictureComplaint.extend({
    imageId: Id,
    target: PictureTarget,
    liked: z.boolean().nullable(),
  }),

  /** The reader confirmed that possible spoilers may be shown. */
  'held.reveal': z.object({ targetType: z.enum(['recap', 'question', 'image']), targetId: Id }),

  /** Clears the "updated" and "new clue" marks. */
  'seen.mark': z.object({ targetType: z.enum(['card', 'mystery']), targetIds: z.array(Id).min(1).max(500) }),
  /** Hides the suggestion until a new position arrives. */
  'position.dismiss': z.object({ bookId: Id }),
  /** Where the reader is in the text. The last one that was made counts, not the last one that arrives. */
  'place.save': ReadingPlace.omit({ id: true, at: true }),
  'bookmark.add': Bookmark.omit({ id: true, createdAt: true }).extend({ bookmarkId: Id }),
  'bookmark.delete': z.object({ bookmarkId: Id }),
  'settings.update': Settings.omit({ id: true }).partial(),
} as const satisfies Record<string, z.ZodType>;

export type OpType = keyof typeof OP_SCHEMAS;
export const OP_TYPES = Object.keys(OP_SCHEMAS) as [OpType, ...OpType[]];
export type OpPayload<T extends OpType> = z.infer<(typeof OP_SCHEMAS)[T]>;

/** An operation without its envelope, as screens create it. */
export type OpInput = { [T in OpType]: { type: T; payload: OpPayload<T> } }[OpType];
/** An operation as it is stored in the outbox and sent to the server. */
export type Op = { [T in OpType]: { opId: Id; type: T; payload: OpPayload<T>; at: Timestamp } }[OpType];
export type OpOf<T extends OpType> = Extract<Op, { type: T }>;

const members = OP_TYPES.map((type) =>
  z.object({ opId: Id, type: z.literal(type), payload: OP_SCHEMAS[type], at: Timestamp }),
);

/** Checks one operation, including the payload that belongs to its type. */
export const Op = z.discriminatedUnion(
  'type',
  members as unknown as [(typeof members)[number], ...(typeof members)[number][]],
) as unknown as z.ZodType<Op>;

/** The server refuses larger batches. The outbox sends the rest in the next request. */
export const MAX_OPS_PER_REQUEST = 200;

export const OpsRequest = z.object({
  /** Parsed one by one, so that one broken operation does not block the others. */
  ops: z.array(z.unknown()).min(1).max(MAX_OPS_PER_REQUEST),
});
export type OpsRequest = { ops: Op[] };

export const OpResult = z.object({
  opId: z.string(),
  /**
   * `applied` also covers operations that were applied by an earlier request. After `rejected` the
   * device drops the operation and syncs from 0 to undo its local change. The error is `internal` when the
   * server failed on this one operation, which it would do again.
   */
  status: z.enum(['applied', 'rejected']),
  error: ErrorCode.nullable(),
});
export type OpResult = z.infer<typeof OpResult>;

export const OpsResponse = z.object({ rev: Rev, results: z.array(OpResult) });
export type OpsResponse = z.infer<typeof OpsResponse>;
