import type { Mark, RichText } from '../content';

export interface MarkRequest {
  phrase: string;
  target: Mark['target'];
  targetId: string;
}

const WORD = /[\p{L}\p{N}]/u;

const findWhole = (text: string, phrase: string, from: number): number => {
  for (let at = text.indexOf(phrase, from); at >= 0; at = text.indexOf(phrase, at + 1)) {
    const before = text[at - 1];
    const after = text[at + phrase.length];
    if (!(before && WORD.test(before)) && !(after && WORD.test(after))) return at;
  }
  return -1;
};

/**
 * Turns phrases into marks. Pass the same `seen` set for all texts of one recap or answer, in reading
 * order, so that only the first mention of each target is marked.
 */
export const markText = (
  text: string,
  requests: readonly MarkRequest[],
  seen: Set<string> = new Set(),
): RichText => {
  const marks: Mark[] = [];
  // Longer phrases first, so that a full name wins over a part of it.
  for (const { phrase, target, targetId } of [...requests].sort(
    (a, b) => b.phrase.length - a.phrase.length,
  )) {
    if (phrase === '' || seen.has(targetId)) continue;
    let start = findWhole(text, phrase, 0);
    while (start >= 0 && marks.some((mark) => start < mark.end && start + phrase.length > mark.start)) {
      start = findWhole(text, phrase, start + 1);
    }
    if (start < 0) continue;
    seen.add(targetId);
    marks.push({ start, end: start + phrase.length, target, targetId });
  }
  return { text, marks: marks.sort((a, b) => a.start - b.start) };
};

export interface NamedCard {
  id: string;
  name: string;
  aliases: readonly string[];
  kind: string;
}

const TITLES = new Set(
  (
    'the a an of and king queen prince princess highprince highmarshal marshal general captain commander ' +
    'sergeant lieutenant lord lady brightlord brightness sir dame ser duke duchess count countess baron ' +
    'emperor empress brother sister father mother uncle aunt master mistress doctor professor old young'
  ).split(' '),
);

/**
 * Names that surely mean the card: the name, aliases that resemble it, and the first name of a person. Titles
 * such as "Brightlord" can mean somebody else.
 */
export const sureNames = ({ name, aliases, kind }: Omit<NamedCard, 'id'>): string[] => {
  const words = name.split(/\s+/);
  const own = words.filter((word) => !TITLES.has(word.toLowerCase()));
  const resembles = (alias: string) =>
    alias.length >= 3 &&
    !TITLES.has(alias.toLowerCase()) &&
    (name.startsWith(alias) || alias.split(/\s+/).some((word) => word.length >= 4 && own.includes(word)));
  // A card for several people, such as "Hab, Reesh and Alabet", has no first name.
  const first = kind === 'character' && own[0] && /^[\p{L}'’-]{3,}$/u.test(own[0]) ? [own[0]] : [];
  return [name, ...aliases.filter(resembles), ...first].filter((phrase) => /^\p{Lu}/u.test(phrase));
};

/**
 * Marks the first mention of every known card that a text names without a mark. The stored marks cover only
 * what the AI pointed out, and it leaves out just the people whom every chapter is about. Pass the same `seen`
 * set for all texts that are read together, in reading order.
 */
export const completeMarks = (
  value: RichText,
  cards: readonly NamedCard[],
  seen: Set<string> = new Set(),
): RichText => {
  for (const mark of value.marks) seen.add(mark.targetId);
  const named = cards.map((card) => ({ id: card.id, phrases: [...new Set(sureNames(card))] }));
  const owners = new Map<string, number>();
  for (const phrase of named.flatMap(({ phrases }) => phrases)) {
    owners.set(phrase, (owners.get(phrase) ?? 0) + 1);
  }
  const marks = [...value.marks];
  const wanted = named
    .flatMap(({ id, phrases }) => phrases.map((phrase) => ({ id, phrase })))
    .filter(({ phrase }) => owners.get(phrase) === 1)
    .sort((a, b) => b.phrase.length - a.phrase.length);
  for (const { id, phrase } of wanted) {
    if (seen.has(id)) continue;
    const isTaken = (start: number) =>
      marks.some((mark) => start < mark.end && start + phrase.length > mark.start);
    let start = findWhole(value.text, phrase, 0);
    while (start >= 0 && isTaken(start)) start = findWhole(value.text, phrase, start + 1);
    if (start < 0) continue;
    seen.add(id);
    marks.push({ start, end: start + phrase.length, target: 'card', targetId: id });
  }
  return { text: value.text, marks: marks.sort((a, b) => a.start - b.start) };
};

export type Segment = { text: string; mark: Mark | null };

/** Splits a text at its marks for rendering. Broken or overlapping marks are ignored. */
export const splitMarks = ({ text, marks }: RichText): Segment[] => {
  const segments: Segment[] = [];
  let at = 0;
  for (const mark of marks) {
    if (mark.start < at || mark.end <= mark.start || mark.end > text.length) continue;
    if (mark.start > at) segments.push({ text: text.slice(at, mark.start), mark: null });
    segments.push({ text: text.slice(mark.start, mark.end), mark });
    at = mark.end;
  }
  if (at < text.length) segments.push({ text: text.slice(at), mark: null });
  return segments;
};
