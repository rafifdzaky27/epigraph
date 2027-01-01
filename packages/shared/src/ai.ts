import { z } from 'zod';
import { DIRECTIONS } from './diagrams';
import { CardKind, RelationshipType } from './enums';

/**
 * What the AI must return. These schemas are turned into JSON Schema with `aiJsonSchema`, so they hold
 * plain shapes only: no transforms and no defaults.
 *
 * The AI never sees database ids. Prompts name things with short keys, and the pipeline maps them back:
 * - chapters: `chapterKey(ord)`, for example "ch-7". In a series, earlier books use `chapterKey(ord, 2)`.
 * - known cards and mysteries: "card-1", "mystery-1", numbered per prompt.
 * An exact name or question works in place of a key. Anything else makes that item invalid, and it is dropped.
 */

/** Longest quote to ask for in prompts. Longer ones are still accepted when they match the book. */
export const QUOTE_MAX_WORDS = 12;

export const AiQuote = z.object({
  chapter: z.string().describe('Key of the chapter that contains the quote'),
  quote: z.string().describe(`Copied exactly from that chapter, at most ${QUOTE_MAX_WORDS} words`),
});
export type AiQuote = z.infer<typeof AiQuote>;

const Quotes = z.array(AiQuote);

/** A phrase in the text that names a card or a mystery. */
export const AiMention = z.object({
  phrase: z.string().describe('Exact words from the text above it'),
  kind: z.enum(['card', 'mystery']),
  ref: z.string().describe('Key of a known card or mystery, or its exact name or question'),
});
export type AiMention = z.infer<typeof AiMention>;

export const AiText = z.object({
  text: z.string(),
  quotes: Quotes.describe('At least one quote that supports the text'),
  mentions: z.array(AiMention),
});
export type AiText = z.infer<typeof AiText>;

/** The quotes come before the answer, so that the answer is written from them and not from memory. */
const AiExplained = z.object({
  title: z.string(),
  quotes: Quotes.describe(
    'The words of the text that hold the answer. For a rule: the words that state the rule',
  ),
  text: z.string(),
  mentions: z.array(AiMention),
});

const nodeId = z.string().describe('Short id, unique in this diagram');
const cardRef = z.string().nullable().describe('Key of a known card or exact name of a card in this output');
const unknown = z.array(z.string()).describe('What the text leaves open. Never guess it in the diagram');

/** The same diagrams as in `diagrams.ts`, with evidence for every element. Unproven elements are dropped. */
export const AiDiagram = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('family_tree'),
    people: z.array(z.object({ id: nodeId, label: z.string(), card: cardRef, note: z.string().nullable() })),
    links: z.array(
      z.object({
        kind: z.enum(['parent', 'sibling', 'spouse']).describe('"from" is this of "to"'),
        from: z.string(),
        to: z.string(),
        label: z.string().nullable(),
        quotes: Quotes,
      }),
    ),
    unknown,
  }),
  z.object({
    type: z.literal('positions'),
    cols: z.int().describe('1 to 12'),
    rows: z.int().describe('1 to 12'),
    topLabel: z.string().nullable(),
    items: z.array(
      z.object({
        id: nodeId,
        label: z.string(),
        card: cardRef,
        kind: z.enum(['person', 'group', 'object', 'place']),
        col: z.int().describe('From 0'),
        row: z.int().describe('From 0'),
        quotes: Quotes,
      }),
    ),
    moves: z.array(
      z.object({ from: z.string(), to: z.string(), label: z.string().nullable(), quotes: Quotes }),
    ),
    unknown,
  }),
  z.object({
    type: z.literal('timeline'),
    events: z.array(
      z.object({
        id: nodeId,
        label: z.string(),
        when: z.string().nullable(),
        cards: z.array(z.string()),
        quotes: Quotes,
      }),
    ),
    unknown,
  }),
  z.object({
    type: z.literal('places'),
    places: z.array(z.object({ id: nodeId, label: z.string(), card: cardRef })),
    links: z.array(
      z.object({
        from: z.string(),
        to: z.string(),
        direction: z.enum(DIRECTIONS).nullable().describe('"from" lies in this direction of "to"'),
        distance: z.string().nullable(),
        quotes: Quotes,
      }),
    ),
    unknown,
  }),
]);
export type AiDiagram = z.infer<typeof AiDiagram>;

export const PICTURE_SUBJECTS = ['character', 'scene', 'place', 'map', 'creature', 'object'] as const;
export const PictureSubject = z.enum(PICTURE_SUBJECTS);
export type PictureSubject = z.infer<typeof PictureSubject>;

/** A wish. The pipeline looks for a stored, book or fan art picture and drops the wish without a match. */
export const AiPictureWish = z.object({
  type: z.literal('picture'),
  subject: PictureSubject,
  card: cardRef,
  caption: z.string().describe('What the picture should show, from the text only'),
  search: z.string().describe('Words for an image search. Only names and facts from the supplied text'),
});
export type AiPictureWish = z.infer<typeof AiPictureWish>;

/** The wish of a recap, for which more is searched and which can be drawn. */
export const AiMomentWish = AiPictureWish.extend({
  otherSearches: z.array(z.string()).describe('Up to two wider searches, for when the first finds nothing'),
  drawing: z.string().describe('What an illustrator has to draw, from the text only and without names'),
});

export const AiDiagramWish = z.object({
  type: z.literal('diagram'),
  caption: z.string(),
  diagram: AiDiagram,
});
export type AiDiagramWish = z.infer<typeof AiDiagramWish>;

export const AiVisual = z.discriminatedUnion('type', [AiMomentWish, AiDiagramWish]);
export type AiVisual = z.infer<typeof AiVisual>;

export const AiCardUpdate = z.object({
  ref: z.string().nullable().describe('Key or exact name of a known card, or null for a new one'),
  name: z.string().describe('Name as known after this chapter'),
  kind: CardKind,
  aliases: z.array(z.object({ name: z.string(), quote: z.string() })).describe('New other names'),
  summary: z.string().describe('One or two sentences on who or what this is, as of this chapter'),
  facts: z
    .array(
      z.object({
        text: z.string(),
        quote: z.string().describe('Copied exactly from this chapter'),
        visual: z.boolean().describe('True when an illustrator could draw it'),
      }),
    )
    .describe('Only what is new in this chapter'),
});
export type AiCardUpdate = z.infer<typeof AiCardUpdate>;

export const AiRelationship = z.object({
  from: z.string().describe('Key of a known card or exact name of a card in this output'),
  to: z.string(),
  type: RelationshipType.describe('"from" is this of "to"'),
  label: z.string().describe('Short words for the line, read from "from" to "to"'),
  quote: z.string(),
});
export type AiRelationship = z.infer<typeof AiRelationship>;

export const AiMysteryUpdate = z.object({
  ref: z.string().nullable().describe('Key or exact question of a known mystery, or null for a new one'),
  question: z.string(),
  cards: z.array(z.string()).describe('Keys or exact names of the cards it is about'),
  clues: z.array(z.object({ text: z.string(), quote: z.string() })),
});
export type AiMysteryUpdate = z.infer<typeof AiMysteryUpdate>;

export const AiProposedAnswer = z.object({
  mystery: z.string().describe('Key or exact question of a mystery'),
  answer: z.string(),
  quotes: Quotes,
});
export type AiProposedAnswer = z.infer<typeof AiProposedAnswer>;

/** One chapter: everything the `recap` job needs from a single call. */
export const AiRecap = z.object({
  summary: z.string().describe('One or two sentences for "Previously on"'),
  points: z
    .array(AiText.extend({ title: z.string(), visual: AiVisual.nullable() }))
    .describe('The chapter explained in four to seven parts, most of them with a visual'),
  explained: z.array(AiExplained).describe('Two to five things that can confuse'),
  missed: z.array(AiText).describe('Two to four things the reader might have missed'),
  scenes: z.array(AiText.extend({ title: z.string() })),
  cards: z.array(AiCardUpdate),
  relationships: z.array(AiRelationship),
  mysteries: z.array(AiMysteryUpdate),
  proposedAnswers: z.array(AiProposedAnswer),
  suggestedQuestions: z.array(z.string()).describe('Two or three questions the read chapters can answer'),
});
export type AiRecap = z.infer<typeof AiRecap>;

/** The parts of a recap that explain the chapter, for a recap that was written before they existed. */
export const AiRecapParts = AiRecap.pick({ points: true, explained: true });
export type AiRecapParts = z.infer<typeof AiRecapParts>;

/** A look at all cards together, after the recaps. It fills what a chapter alone does not show. */
export const AiReview = z.object({
  cards: z.array(
    z.object({
      ref: z.string().describe('Key of a known card'),
      summary: z.string(),
      name: z.string().nullable().describe('A better main name from its own names, or null'),
    }),
  ),
  relationships: z.array(
    AiRelationship.extend({ chapter: z.string().describe('Key of the quoted chapter') }),
  ),
  terms: z.array(z.string()).describe('At most 16 words of the invented world without a card'),
  answers: z.array(AiProposedAnswer),
  duplicates: z.array(z.object({ keep: z.string(), drop: z.string() })).describe('Keys of known mysteries'),
});
export type AiReview = z.infer<typeof AiReview>;

export const AiTerms = z.object({
  cards: z.array(
    z.object({
      name: z.string(),
      kind: CardKind,
      summary: z.string(),
      facts: z.array(AiQuote.extend({ text: z.string(), visual: z.boolean() })),
    }),
  ),
});
export type AiTerms = z.infer<typeof AiTerms>;

export const AUDIT_VERDICTS = ['ok', 'hint', 'leak', 'unsupported'] as const;

/**
 * The second AI call. It gets numbered items and returns only what is wrong with them. The verdict has no
 * free text, because a reason in words could itself be a spoiler.
 */
export const AiAudit = z.object({
  items: z.array(
    z.object({
      key: z.string().describe('Key of the checked item, for example "points.0"'),
      verdict: z.enum(AUDIT_VERDICTS),
    }),
  ),
});
export type AiAudit = z.infer<typeof AiAudit>;

export const AiAnswer = z.object({
  status: z.enum(['answered', 'not_revealed']),
  blocks: z
    .array(
      z.discriminatedUnion('type', [
        AiText.extend({ type: z.literal('text') }),
        AiPictureWish,
        AiDiagramWish,
      ]),
    )
    .describe('The answer from top to bottom. Empty when the status is not_revealed'),
  clues: Quotes.describe('For not_revealed: quotes that touch the question. Otherwise empty'),
  mystery: z.string().nullable().describe('Key of a known mystery that asks the same'),
});
export type AiAnswer = z.infer<typeof AiAnswer>;

/** Checks pictures against the read chapters. `key` names the picture in the prompt. */
export const AiPictureCheck = z.object({
  pictures: z.array(
    z.object({
      key: z.string(),
      /** Who or what stands in the picture, judged before anything else. */
      shows: z.enum(['subject_alone', 'subject_with_others', 'somebody_else', 'unclear']),
      /** What in it could tell the reader something new. It may be a spoiler itself: never store or show it. */
      doubt: z.string().nullable(),
      verdict: z.enum(['safe', 'doubtful', 'spoiler', 'unrelated']),
      /** Null when nothing recognisable was found. Built from the read chapters only. */
      description: z.string().nullable(),
      /** Chapters that support what the picture shows. They become the dependencies of the picture. */
      chapters: z.array(z.string()),
      /** Known people and things in it. The chapters of these names become dependencies too. */
      names: z.array(z.string()),
      /** For the next try of a drawing. It may be a spoiler itself: never store or show it. */
      mistake: z
        .string()
        .nullable()
        .describe(
          'For a drawing that deserves a FIT of 2 or less: what is wrong, in one sentence. Otherwise null',
        ),
      contrary: z
        .string()
        .nullable()
        .describe(
          'Only with <looks>: a lasting look of the subject that is missing or different where it could be seen, and how it really is, in one sentence. Otherwise null',
        ),
      foreign: z
        .string()
        .nullable()
        .describe(
          'Only with <world>: things around the subject that come from old Europe or our own time and stand in no fact, in one sentence. Otherwise null',
        ),
      fit: z.number().describe('From 1 to 5: how well it serves as the one picture of the subject'),
      closeToReference: z.boolean().describe('Nearly the same composition as a supplied reference'),
    }),
  ),
});
export type AiPictureCheck = z.infer<typeof AiPictureCheck>;

/** Visual facts for an illustrator. The prompt for the image model is built from them in code. */
export const AiVisualFacts = z.object({
  facts: z.array(z.object({ fact: z.string(), chapter: z.string(), quote: z.string() })),
  unknown: z.array(z.string()),
});
export type AiVisualFacts = z.infer<typeof AiVisualFacts>;

/** What the land, the plants and the buildings of a book look like. */
export const AiWorldFacts = z.object({
  facts: z.array(z.object({ place: z.string(), fact: z.string(), chapter: z.string(), quote: z.string() })),
});
export type AiWorldFacts = z.infer<typeof AiWorldFacts>;

/** A scene in words for a program that draws and knows nothing about the book. */
export const AiDrawingBrief = z.object({
  /** Chapters whose facts were added. They become dependencies of the picture. */
  chapters: z.array(z.string()),
  text: z.string().describe('What the picture shows, without names'),
});
export type AiDrawingBrief = z.infer<typeof AiDrawingBrief>;

/** What to look for in the read chapters before a question is answered. The reader never sees it. */
export const AiSearch = z.object({
  names: z.array(z.string()),
  words: z.array(z.string()),
});
export type AiSearch = z.infer<typeof AiSearch>;

/** One book of a series in short, for the reader who begins the next one. */
export const AiStory = z.object({
  parts: z.array(z.object({ title: z.string(), text: z.string() })),
  people: z.array(z.object({ name: z.string(), text: z.string() })),
});
export type AiStory = z.infer<typeof AiStory>;

/** Where photos show the spine of a book, the best one first. */
export const AiSpine = z.object({
  spines: z.array(
    z.object({
      photo: z.string().describe('The key of the photo'),
      isSameDesign: z.boolean(),
      corners: z.array(z.object({ x: z.number(), y: z.number() })).describe('Four, in any order'),
      head: z.enum(['top', 'right', 'bottom', 'left']),
    }),
  ),
});
export type AiSpine = z.infer<typeof AiSpine>;

export const AI_SCHEMAS = {
  recap: AiRecap,
  audit: AiAudit,
  search: AiSearch,
  answer: AiAnswer,
  picture_check: AiPictureCheck,
  visual_facts: AiVisualFacts,
  world_facts: AiWorldFacts,
  drawing_brief: AiDrawingBrief,
  review: AiReview,
  terms: AiTerms,
  story: AiStory,
  book_spine: AiSpine,
} as const;

export type AiTask = keyof typeof AI_SCHEMAS;
export type AiOutput<T extends AiTask> = z.infer<(typeof AI_SCHEMAS)[T]>;

/**
 * JSON Schema for the AI. Structured outputs know `anyOf` but not `oneOf`, and no number ranges. The answer is
 * checked with the Zod schema afterwards, so nothing is lost.
 */
export const aiJsonSchema = (schema: z.ZodType): Record<string, unknown> => {
  const { $schema: _, ...json } = z.toJSONSchema(schema, {
    override: ({ jsonSchema }) => {
      if (jsonSchema.oneOf) {
        jsonSchema.anyOf = jsonSchema.oneOf;
        delete jsonSchema.oneOf;
      }
      delete jsonSchema.minimum;
      delete jsonSchema.maximum;
    },
  });
  return json;
};
