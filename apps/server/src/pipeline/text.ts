import { MAX_CAPTION, type RelationshipType } from '@epigraph/shared';

/** Text of the book, the reader or an AI may contain anything, but nothing that looks like one of our tags. */
export const plain = (text: string): string => text.replaceAll('<', '‹').replaceAll('>', '›');

export const attribute = (text: string): string => plain(text).replaceAll('"', '”').replace(/\s+/g, ' ');

/** Shortens at a word. Only for limits that a well-behaved output rarely reaches. */
export const clip = (text: string, max: number): string => {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  const cut = trimmed.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max / 2)).trimEnd()}…`;
};

/** The description of a picture has no limit, but a caption has one. */
export const captionFrom = (text: string): string => clip(text, MAX_CAPTION);

const TIES: Record<RelationshipType, string> = {
  parent: 'is a parent of',
  sibling: 'is a sibling of',
  spouse: 'is married to',
  relative: 'is a relative of',
  serves: 'serves',
  member: 'is a member of',
  leads: 'leads',
  ally: 'is an ally of',
  enemy: 'is an enemy of',
  same_as: 'is the same as',
  other: 'is connected to',
};

/** A relationship as a sentence, for a prompt. */
export const tieText = (from: string, type: RelationshipType, to: string): string =>
  `${from} ${TIES[type]} ${to}`;

/** The reading position in a prompt. Without the note the AI takes skipped chapters for known ones. */
export const readUpTo = (label: string, skipped: boolean): string =>
  skipped ? `${label} (some earlier chapters were skipped)` : label;
