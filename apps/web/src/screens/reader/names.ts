import { type Card, type ChapterPages, type Id, sureNames } from '@epigraph/shared';

/** Finds the names of cards in the text of the book. Plain comparison of words: no AI has a part in it. */

export interface NameMark {
  start: number;
  end: number;
  cardId: Id;
}

/** Names by their first word, the longest first. */
export type NameIndex = ReadonlyMap<string, readonly { phrase: string; cardId: Id }[]>;

const FIRST_WORD = /^[\p{L}\p{N}]+/u;
const WORD_START = /(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}]*/gu;
const LETTER = /[\p{L}\p{N}]/u;

export const indexNames = (cards: readonly Pick<Card, 'id' | 'name' | 'aliases' | 'kind'>[]): NameIndex => {
  const owners = new Map<string, Id | null>();
  for (const card of cards) {
    // A phrase that fits two cards leads to neither.
    for (const phrase of new Set(sureNames(card))) owners.set(phrase, owners.has(phrase) ? null : card.id);
  }
  const index = new Map<string, { phrase: string; cardId: Id }[]>();
  for (const [phrase, cardId] of owners) {
    const [first] = FIRST_WORD.exec(phrase) ?? [];
    if (!cardId || !first) continue;
    index.set(first, [...(index.get(first) ?? []), { phrase, cardId }]);
  }
  for (const list of index.values()) list.sort((a, b) => b.phrase.length - a.phrase.length);
  return index;
};

export const findNames = (text: string, index: NameIndex): NameMark[] => {
  const marks: NameMark[] = [];
  let free = 0;
  for (const { 0: word, index: start } of text.matchAll(WORD_START)) {
    if (start < free) continue;
    const found = index
      .get(word)
      ?.find(
        ({ phrase }) => text.startsWith(phrase, start) && !LETTER.test(text[start + phrase.length] ?? ''),
      );
    if (!found) continue;
    free = start + found.phrase.length;
    marks.push({ start, end: free, cardId: found.cardId });
  }
  return marks;
};

/** A name gets its line again only after so many characters, about a page of a phone. */
const LINE_AGAIN = 900;

/** Says for the names of a chapter, in reading order, which ones have a line under them. */
export const createLines = () => {
  const last = new Map<Id, number>();
  return (cardId: Id, at: number): boolean => {
    const before = last.get(cardId);
    if (before !== undefined && at - before < LINE_AGAIN) return false;
    last.set(cardId, at);
    return true;
  };
};

const SENTENCE_START = /(^|[.!?:…—“"‘([]|[.!?…][”"’'])\s*$/u;

/**
 * The name at a place of a text, when the reader meets it for the first time: a capital inside a sentence, and no
 * earlier chapter has the word. Looked up on a tap only.
 */
export const newNameAt = (
  text: string,
  at: number,
  earlier: readonly ChapterPages[],
): { name: string; start: number; end: number } | null => {
  const word = /[\p{L}\p{N}’'-]/u;
  let start = at;
  let end = at;
  while (start > 0 && word.test(text[start - 1] ?? '')) start -= 1;
  while (end < text.length && word.test(text[end] ?? '')) end += 1;
  const name = text.slice(start, end).replace(/['’]s?$/u, '');
  if (!/^\p{Lu}\p{L}{2,}/u.test(name) || SENTENCE_START.test(text.slice(0, start))) return null;
  const whole = new RegExp(`(?<![\\p{L}\\p{N}])${name}(?![\\p{L}\\p{N}])`, 'iu');
  const isKnown = earlier.some(({ pieces }) =>
    pieces.some((piece) => piece.type === 'text' && whole.test(piece.text)),
  );
  return isKnown ? null : { name, start, end: start + name.length };
};
