import { z } from 'zod';
import { Diagram } from './diagrams';
import { Id } from './ids';

/** Where a statement comes from. `quote` is copied from the book text, never from the AI output. */
export const Source = z.object({
  chapterId: Id,
  quote: z.string().max(400).nullable(),
});
export type Source = z.infer<typeof Source>;

/** Marks a part of a text that opens a card or a mystery. Offsets are UTF-16 code units. */
export const Mark = z.object({
  start: z.int().min(0),
  end: z.int().min(1),
  target: z.enum(['card', 'mystery']),
  targetId: Id,
});
export type Mark = z.infer<typeof Mark>;

/**
 * Text with marks. Marks are sorted, never overlap and cover only the first mention of a target in
 * one recap or answer. When the target is not on the device, the interface shows plain text.
 */
export const RichText = z.object({
  text: z.string().min(1),
  marks: z.array(Mark),
});
export type RichText = z.infer<typeof RichText>;

export const TextBlock = z.object({
  type: z.literal('text'),
  id: Id,
  /** A few words above the text. Notes that are only one statement have none. */
  title: z.string().min(1).max(120).optional(),
  body: RichText,
  sources: z.array(Source),
});
export type TextBlock = z.infer<typeof TextBlock>;

/** The longest caption of a picture or a diagram. */
export const MAX_CAPTION = 200;

export const PictureBlock = z.object({
  type: z.literal('picture'),
  id: Id,
  imageId: Id,
  /** What the picture shows. The credit comes from the image row. */
  caption: z.string().max(MAX_CAPTION),
  /** The card that `Open card` leads to. */
  cardId: Id.nullable(),
});
export type PictureBlock = z.infer<typeof PictureBlock>;

export const DiagramBlock = z.object({
  type: z.literal('diagram'),
  id: Id,
  caption: z.string().max(MAX_CAPTION),
  diagram: Diagram,
  sources: z.array(Source).min(1),
});
export type DiagramBlock = z.infer<typeof DiagramBlock>;

/** Recaps and answers are read top to bottom: text, picture or diagram, more text. */
export const Block = z.discriminatedUnion('type', [TextBlock, PictureBlock, DiagramBlock]);
export type Block = z.infer<typeof Block>;

/** Pictures and diagrams together, in the main points of one recap. */
export const MAX_RECAP_VISUALS = 5;

/** Recaps below this version retell a chapter without explaining it, and are written again. */
export const RECAP_VERSION = 2;

export const RecapScene = z.object({
  id: Id,
  title: z.string().min(1).max(120),
  body: RichText,
  sources: z.array(Source),
});
export type RecapScene = z.infer<typeof RecapScene>;

export const RecapBody = z.object({
  /** One or two sentences. Book home joins the latest ones into "Previously on". */
  summary: z.string().min(1).max(600),
  /** Absent in the first recaps. See `RECAP_VERSION`. */
  version: z.int().optional(),
  /** The parts of the chapter, each a text block with a title. Its visuals follow it. */
  blocks: z.array(Block).min(1),
  /** Rules, words and reasons that a reader can stumble over. */
  explained: z.array(TextBlock).optional(),
  missed: z.array(TextBlock),
  scenes: z.array(RecapScene),
  /** Cards and mysteries that appear in this chapter, in order of importance. */
  cardIds: z.array(Id),
  mysteryIds: z.array(Id),
  /** Questions to suggest on the Ask screen. All of them can be answered from read chapters. */
  suggestedQuestions: z.array(z.string().max(200)).max(5),
  /** Found pictures that were left out because they may be spoilers. Only the number is shown. */
  doubtfulPictures: z.int().min(0),
});
export type RecapBody = z.infer<typeof RecapBody>;

export const AnswerBody = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('answered'),
    blocks: z.array(Block).min(1),
  }),
  z.object({
    kind: z.literal('not_revealed'),
    /** The interface builds the fixed sentence with `notRevealedSentence`. No AI text is shown. */
    asOfChapterId: Id,
    clues: z.array(z.object({ chapterId: Id, quote: z.string().min(1).max(400) })),
  }),
]);
export type AnswerBody = z.infer<typeof AnswerBody>;
