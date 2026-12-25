import type { CardKind, Image, RelationshipType } from '@epigraph/shared';

export const KIND_NAMES: Record<CardKind, string> = {
  character: 'Character',
  place: 'Place',
  group: 'Group',
  creature: 'Creature',
  object: 'Object',
  term: 'Term',
};

export const SUMMARY_HEADINGS: Record<CardKind, string> = {
  character: 'Who is this?',
  place: 'What is this place?',
  group: 'Who are they?',
  creature: 'What is this creature?',
  object: 'What is this?',
  term: 'What does it mean?',
};

export const pictureSource = (image: Image): string => {
  if (image.origin === 'ai') return 'AI generated';
  if (image.origin === 'book') return 'From the book';
  return image.artist ?? image.sourceName ?? 'Pasted picture';
};

/** Labels come from the AI or the book and start with a small letter most of the time. */
export const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

const MUTUAL: readonly RelationshipType[] = ['sibling', 'spouse', 'relative'];

/** A label reads from `from` to `to`, so on the page of `from` it has to say whom it describes. */
export const relationshipLine = (
  relationship: { type: RelationshipType; label: string },
  direction: 'from' | 'to',
  name: string,
): string => {
  if (relationship.type === 'same_as') return 'Same person';
  if (direction === 'to' || MUTUAL.includes(relationship.type)) return capital(relationship.label);
  return `${capital(relationship.label)}, said of ${name}`;
};
