import { z } from 'zod';

export const CHAPTER_KINDS = ['prelude', 'prologue', 'chapter', 'interlude', 'epilogue', 'other'] as const;
export const ChapterKind = z.enum(CHAPTER_KINDS);
export type ChapterKind = z.infer<typeof ChapterKind>;

export const CARD_KINDS = ['character', 'place', 'group', 'creature', 'object', 'term'] as const;
export const CardKind = z.enum(CARD_KINDS);
export type CardKind = z.infer<typeof CardKind>;

/**
 * Read as "`from` is the <type> of `to`": parent means that `from` is a parent of `to`.
 * `same_as` links two cards that turn out to be one person, so that no card is ever merged
 * and unticking the revealing chapter separates them again.
 */
export const RELATIONSHIP_TYPES = [
  'parent',
  'sibling',
  'spouse',
  'relative',
  'serves',
  'member',
  'leads',
  'ally',
  'enemy',
  'same_as',
  'other',
] as const;
export const RelationshipType = z.enum(RELATIONSHIP_TYPES);
export type RelationshipType = z.infer<typeof RelationshipType>;

/** Types drawn in the family tree. */
export const FAMILY_TYPES: readonly RelationshipType[] = ['parent', 'sibling', 'spouse', 'relative'];

export const IMAGE_ORIGINS = ['book', 'fanart', 'ai', 'link'] as const;
export const ImageOrigin = z.enum(IMAGE_ORIGINS);
export type ImageOrigin = z.infer<typeof ImageOrigin>;

/** Pictures that the reader wants to see. Covers always stay. */
export const PICTURES_SHOWN = ['all', 'no_ai', 'none'] as const;
export type PicturesShown = (typeof PICTURES_SHOWN)[number];

/** `thumb` is 400 px wide and `screen` 1600 px at most. `blur` is tiny and shows no detail. */
export const IMAGE_VARIANTS = ['blur', 'thumb', 'screen', 'original'] as const;
export const ImageVariant = z.enum(IMAGE_VARIANTS);
export type ImageVariant = z.infer<typeof ImageVariant>;

/** How much AI work a book gets, chosen when it is added. */
export const AI_MODES = ['low', 'medium', 'high'] as const;
export const AiMode = z.enum(AI_MODES);
export type AiMode = z.infer<typeof AiMode>;

/** What a reader can say is wrong with a picture. */
export const PICTURE_FAULTS = ['person', 'clothes', 'place', 'moment', 'style'] as const;
export const PictureFault = z.enum(PICTURE_FAULTS);
export type PictureFault = z.infer<typeof PictureFault>;

export const Origin = z.enum(['ai', 'user']);
export type Origin = z.infer<typeof Origin>;

export const MysteryStatus = z.enum(['open', 'solved']);
export type MysteryStatus = z.infer<typeof MysteryStatus>;

export const NoteTarget = z.enum(['book', 'chapter', 'card', 'mystery']);
export type NoteTarget = z.infer<typeof NoteTarget>;
